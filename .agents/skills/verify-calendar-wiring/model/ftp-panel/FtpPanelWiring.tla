---- MODULE FtpPanelWiring ----
EXTENDS Naturals

\* Renderer controller/store wiring for Activity review's FTP panel and sheet.
\*
\* Code anchors (sync commit 0a46c925a):
\*   - apps/desktop-renderer/src/activity-review/ftp-controller.ts:
\*       createFtpController (load, open, close, answer)
\*   - apps/desktop-renderer/src/ui/activity-review/FtpSheet.tsx: FtpSheet
\*
\* panelKind is what the FTP sheet renders. A ready state with sheetRead = "checking"
\* (open() waits for a fresh read) renders FtpSheet's reading line, so it is
\* panelKind = "loading" here; sheetRead = "failed" renders its could-not-read
\* line, panelKind = "unavailable". The page keeps the cached read for Next.
\* ver abstracts the FTP history signature (ftpHistorySignature: current + history).
\*   - apps/desktop-renderer/src/activity-review/wiring.ts:
\*       startActivityReview (ftp publish + lastFtpHistory/refreshRides, written,
\*       ftpActions, lapsLanded/fileLanded/decide -> ftp.load, store.subscribe)

CONSTANTS
  OpenPublishesCachedRead,     \* ftp-controller.ts: open() lets FtpSheet render the cached read before load() resolves
  LeaveViewClosesFtpSheet,     \* activity-review/wiring.ts: leaving and entering activity-review call ftp.close()
  LoadBlockedDuringAnswer,     \* ftp-controller.ts: load() returns before bumping generation while busy !== null; its read once the answer lands is an ordinary later load here; its read once the answer lands is an ordinary later load here
  LoadClearsNotice,            \* ftp-controller.ts: load() resets notice to "none" when the FTP history signature changes
  AnswerGuardsBusyAndProposal, \* ftp-controller.ts: answer() guards busy !== null and proposal.kind === "none"
  CloseGuardsBusy              \* ftp-controller.ts: close() guards state.busy !== null

MaxGen == 4
MaxVer == 3

VARIABLES
  view,                    \* "other" | "activity-review"
  coachVer,                \* 1..MaxVer: authoritative coach FTP/proposal version
  coachProposal,           \* "shown" | "none"
  panelKind,               \* "loading" | "ready" | "unavailable"
  panelOpen,               \* BOOLEAN
  panelVer,                \* 0..MaxVer (0 when not ready)
  panelProposal,           \* "none" | "shown"
  panelBusy,               \* BOOLEAN (ftpPanel.busy !== null)
  panelNotice,             \* "none" | "written" | "failed"
  writtenVer,              \* 0..MaxVer: version actually written by answer("confirm")
  gen,                     \* 0..MaxGen: generation counter in createFtpController
  loadInFlight,            \* [active: BOOLEAN, mine: 0..MaxGen, ver: 0..MaxVer, prop: {"none", "shown"}]
  answerInFlight,          \* BOOLEAN: deps.answer() RPC currently in flight
  lastSig,                 \* 0..MaxVer: lastFtpHistory signature in activity-review/wiring.ts
  ridesVer,                \* 0..MaxVer: FTP version rides list was last refreshed against
  staleOpenFlash,          \* TRUE if opening sheet or re-entering view rendered stale FTP data
  answerClobbered,         \* TRUE if load() overwrote state during busy answer or after newer answer
  refreshSuppressed,       \* TRUE if a changed FTP on load() skipped refreshRides() due to notice = "written"
  doubleAnswerOrBadClose   \* TRUE if answer() overlapped / fired without proposal, or close() ran while busy

vars == <<
  view, coachVer, coachProposal, panelKind, panelOpen, panelVer, panelProposal,
  panelBusy, panelNotice, writtenVer, gen, loadInFlight, answerInFlight,
  lastSig, ridesVer, staleOpenFlash, answerClobbered, refreshSuppressed,
  doubleAnswerOrBadClose
>>

IdleLoad == [active |-> FALSE, mine |-> 0, ver |-> 0, prop |-> "none"]

TypeOK ==
  /\ view \in {"other", "activity-review"}
  /\ coachVer \in 1..MaxVer
  /\ coachProposal \in {"shown", "none"}
  /\ panelKind \in {"loading", "ready", "unavailable"}
  /\ panelOpen \in BOOLEAN
  /\ panelVer \in 0..MaxVer
  /\ panelProposal \in {"none", "shown"}
  /\ panelBusy \in BOOLEAN
  /\ panelNotice \in {"none", "written", "failed"}
  /\ writtenVer \in 0..MaxVer
  /\ gen \in 0..MaxGen
  /\ loadInFlight.active \in BOOLEAN
  /\ loadInFlight.mine \in 0..MaxGen
  /\ loadInFlight.ver \in 0..MaxVer
  /\ loadInFlight.prop \in {"none", "shown"}
  /\ answerInFlight \in BOOLEAN
  /\ lastSig \in 0..MaxVer
  /\ ridesVer \in 0..MaxVer
  /\ staleOpenFlash \in BOOLEAN
  /\ answerClobbered \in BOOLEAN
  /\ refreshSuppressed \in BOOLEAN
  /\ doubleAnswerOrBadClose \in BOOLEAN

Init ==
  /\ view = "other"
  /\ coachVer = 1
  /\ coachProposal = "shown"
  /\ panelKind = "loading"
  /\ panelOpen = FALSE
  /\ panelVer = 0
  /\ panelProposal = "none"
  /\ panelBusy = FALSE
  /\ panelNotice = "none"
  /\ writtenVer = 0
  /\ gen = 0
  /\ loadInFlight = IdleLoad
  /\ answerInFlight = FALSE
  /\ lastSig = 0
  /\ ridesVer = 0
  /\ staleOpenFlash = FALSE
  /\ answerClobbered = FALSE
  /\ refreshSuppressed = FALSE
  /\ doubleAnswerOrBadClose = FALSE

\* Athlete enters Activity review (activity-review/wiring.ts:170-173 -> controller.open() + ftp.load()).
EnterActivityReview ==
  /\ view = "other"
  /\ gen < MaxGen
  /\ view' = "activity-review"
  /\ ridesVer' = coachVer
  /\ LET nextOpen == IF LeaveViewClosesFtpSheet /\ ~panelBusy THEN FALSE ELSE panelOpen IN
       /\ panelOpen' = nextOpen
       /\ staleOpenFlash' =
            (staleOpenFlash \/
              (nextOpen /\ panelKind = "ready" /\ ~panelBusy /\
                (panelVer /= coachVer \/ panelProposal /= coachProposal)))
  /\ IF LoadBlockedDuringAnswer /\ panelBusy THEN
       /\ UNCHANGED <<panelKind, gen, loadInFlight>>
     ELSE
       /\ gen' = gen + 1
       /\ panelKind' = IF panelKind /= "ready" THEN "loading" ELSE panelKind
       /\ loadInFlight' = [active |-> TRUE, mine |-> gen + 1, ver |-> coachVer, prop |-> coachProposal]
  /\ UNCHANGED <<
       coachVer, coachProposal, panelVer, panelProposal, panelBusy,
       panelNotice, writtenVer, answerInFlight, lastSig, answerClobbered,
       refreshSuppressed, doubleAnswerOrBadClose
     >>

\* Athlete leaves Activity review for another view (activity-review/wiring.ts:169-179).
LeaveActivityReview ==
  /\ view = "activity-review"
  /\ view' = "other"
  /\ panelOpen' = IF LeaveViewClosesFtpSheet /\ ~panelBusy THEN FALSE ELSE panelOpen
  /\ UNCHANGED <<
       coachVer, coachProposal, panelKind, panelVer, panelProposal, panelBusy,
       panelNotice, writtenVer, gen, loadInFlight, answerInFlight, lastSig,
       ridesVer, staleOpenFlash, answerClobbered, refreshSuppressed,
       doubleAnswerOrBadClose
     >>

\* Coach FTP or proposal reason/basis changes externally (intervals.icu edit, sync, or threshold ride laps).
CoachFtpChangesExternally ==
  \* The FTP history changes (ver bumps) or only the proposal does (ver stays,
  \* as ftpHistorySignature ignores the proposal).
  /\ \E bump \in BOOLEAN, nextProp \in {"shown", "none"} :
       /\ bump => coachVer < MaxVer
       /\ bump \/ nextProp /= coachProposal
       /\ coachVer' = IF bump THEN coachVer + 1 ELSE coachVer
       /\ coachProposal' = nextProp
  /\ UNCHANGED <<
       view, panelKind, panelOpen, panelVer, panelProposal, panelBusy,
       panelNotice, writtenVer, gen, loadInFlight, answerInFlight, lastSig,
       ridesVer, staleOpenFlash, answerClobbered, refreshSuppressed,
       doubleAnswerOrBadClose
     >>

\* Athlete presses FTP / Review FTP to open the FTP sheet (ftp-controller.ts:71-78).
OpenFtpSheet ==
  /\ view = "activity-review"
  /\ ~panelOpen
  /\ gen < MaxGen
  /\ panelOpen' = TRUE
  /\ IF OpenPublishesCachedRead THEN
       /\ panelNotice' = IF panelKind = "ready" THEN "none" ELSE panelNotice
       /\ staleOpenFlash' =
            (staleOpenFlash \/
              (panelKind = "ready" /\
                (panelVer /= coachVer \/ panelProposal /= coachProposal)))
       /\ IF LoadBlockedDuringAnswer /\ panelBusy THEN
            /\ UNCHANGED <<panelKind, gen, loadInFlight>>
          ELSE
            /\ gen' = gen + 1
            /\ panelKind' = IF panelKind /= "ready" THEN "loading" ELSE panelKind
            /\ loadInFlight' = [active |-> TRUE, mine |-> gen + 1, ver |-> coachVer, prop |-> coachProposal]
     ELSE
       \* open() sets sheetRead = "checking": FtpSheet shows its reading line, not the cached read,
       \* until the fresh read resolves (answer() refuses meanwhile).
       /\ panelNotice' = "none"
       /\ UNCHANGED staleOpenFlash
       /\ IF LoadBlockedDuringAnswer /\ panelBusy THEN
            /\ UNCHANGED <<panelKind, gen, loadInFlight>>
          ELSE
            /\ panelKind' = "loading"
            /\ gen' = gen + 1
            /\ loadInFlight' = [active |-> TRUE, mine |-> gen + 1, ver |-> coachVer, prop |-> coachProposal]
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelVer, panelProposal, panelBusy,
       writtenVer, answerInFlight, lastSig, ridesVer, answerClobbered,
       refreshSuppressed, doubleAnswerOrBadClose
     >>

\* Athlete clicks Close / Escape on FTP sheet (ftp-controller.ts:79-82).
CloseFtpSheet ==
  /\ view = "activity-review"
  /\ panelOpen
  /\ (~CloseGuardsBusy \/ ~(panelKind = "ready" /\ panelBusy))
  /\ panelOpen' = FALSE
  /\ doubleAnswerOrBadClose' = (doubleAnswerOrBadClose \/ (panelKind = "ready" /\ panelBusy))
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelKind, panelVer, panelProposal,
       panelBusy, panelNotice, writtenVer, gen, loadInFlight, answerInFlight,
       lastSig, ridesVer, staleOpenFlash, answerClobbered, refreshSuppressed
     >>

\* A background event on Activity review calls ftp.load() (lapsLanded, fileLanded, or decide in wiring.ts).
BackgroundTriggerFtpLoad ==
  /\ view = "activity-review"
  /\ gen < MaxGen
  /\ IF LoadBlockedDuringAnswer /\ panelBusy THEN
       UNCHANGED <<panelKind, gen, loadInFlight>>
     ELSE
       /\ gen' = gen + 1
       /\ panelKind' = IF panelKind /= "ready" THEN "loading" ELSE panelKind
       /\ loadInFlight' = [active |-> TRUE, mine |-> gen + 1, ver |-> coachVer, prop |-> coachProposal]
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelOpen, panelVer, panelProposal,
       panelBusy, panelNotice, writtenVer, answerInFlight, lastSig, ridesVer,
       staleOpenFlash, answerClobbered, refreshSuppressed, doubleAnswerOrBadClose
     >>

\* In-flight ftp.load() RPC resolves with status = "ftp" (ftp-controller.ts:58-67 + wiring.ts:112-120).
LoadResolvesOk ==
  /\ loadInFlight.active
  /\ loadInFlight' = IdleLoad
  /\ IF loadInFlight.mine /= gen THEN
       UNCHANGED <<
         panelKind, panelVer, panelProposal, panelNotice, lastSig, ridesVer,
         answerClobbered, refreshSuppressed
       >>
     ELSE
       LET
         nextNotice ==
           IF panelKind = "ready" THEN
             IF LoadClearsNotice /\ loadInFlight.ver /= panelVer THEN "none" ELSE panelNotice
           ELSE "none"
         changed == (lastSig /= 0 /\ lastSig /= loadInFlight.ver)
         clobbers ==
           panelBusy \/ (writtenVer > 0 /\ loadInFlight.ver < writtenVer)
       IN
         /\ panelKind' = "ready"
         /\ panelVer' = loadInFlight.ver
         /\ panelProposal' = loadInFlight.prop
         /\ panelNotice' = nextNotice
         /\ lastSig' = loadInFlight.ver
         /\ ridesVer' = IF changed /\ nextNotice /= "written" THEN loadInFlight.ver ELSE ridesVer
         /\ refreshSuppressed' = (refreshSuppressed \/ (changed /\ nextNotice = "written"))
         /\ answerClobbered' = (answerClobbered \/ clobbers)
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelOpen, panelBusy, writtenVer, gen,
       answerInFlight, staleOpenFlash, doubleAnswerOrBadClose
     >>

\* In-flight ftp.load() RPC fails or returns non-ftp. A sheet still checking its
\* open read (panelKind = "loading") marks sheetRead = "failed" and says the FTP could
\* not be read rather than show the cached read; the page keeps that read.
LoadResolvesFailed ==
  /\ loadInFlight.active
  /\ loadInFlight' = IdleLoad
  /\ IF loadInFlight.mine /= gen THEN
       UNCHANGED panelKind
     ELSE
       panelKind' = IF panelKind /= "ready" THEN "unavailable" ELSE panelKind
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelOpen, panelVer, panelProposal,
       panelBusy, panelNotice, writtenVer, gen, answerInFlight, lastSig,
       ridesVer, staleOpenFlash, answerClobbered, refreshSuppressed,
       doubleAnswerOrBadClose
     >>

\* Athlete presses Confirm / Keep / Use on the proposal card (ftp-controller.ts:83-94).
StartFtpAnswer ==
  /\ view = "activity-review"
  /\ panelOpen
  /\ panelKind = "ready"
  /\ gen < MaxGen
  /\ (~AnswerGuardsBusyAndProposal \/ (~panelBusy /\ panelProposal = "shown"))
  /\ doubleAnswerOrBadClose' = (doubleAnswerOrBadClose \/ answerInFlight \/ panelProposal = "none")
  /\ gen' = gen + 1
  /\ panelBusy' = TRUE
  /\ panelNotice' = "none"
  /\ answerInFlight' = TRUE
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelKind, panelOpen, panelVer,
       panelProposal, writtenVer, loadInFlight, lastSig, ridesVer,
       staleOpenFlash, answerClobbered, refreshSuppressed
     >>

\* In-flight deps.answer() resolves with outcome = "written" (ftp-controller.ts:98-105 + wiring.ts:121-124).
AnswerResolvesWritten ==
  /\ answerInFlight
  /\ coachVer < MaxVer
  /\ LET nextVer == coachVer + 1 IN
       /\ answerInFlight' = FALSE
       /\ coachVer' = nextVer
       /\ coachProposal' = "none"
       /\ panelKind' = "ready"
       /\ panelVer' = nextVer
       /\ panelProposal' = "none"
       /\ panelBusy' = FALSE
       /\ panelNotice' = "written"
       /\ writtenVer' = nextVer
       /\ lastSig' = nextVer
       /\ ridesVer' = nextVer
  /\ UNCHANGED <<
       view, panelOpen, gen, loadInFlight, staleOpenFlash, answerClobbered,
       refreshSuppressed, doubleAnswerOrBadClose
     >>

\* In-flight deps.answer() rejects (ftp-controller.ts:95-104).
AnswerResolvesFailed ==
  /\ answerInFlight
  /\ answerInFlight' = FALSE
  /\ panelBusy' = FALSE
  /\ panelNotice' = "failed"
  /\ UNCHANGED <<
       view, coachVer, coachProposal, panelKind, panelOpen, panelVer,
       panelProposal, writtenVer, gen, loadInFlight, lastSig, ridesVer,
       staleOpenFlash, answerClobbered, refreshSuppressed,
       doubleAnswerOrBadClose
     >>

Next ==
  \/ EnterActivityReview
  \/ LeaveActivityReview
  \/ CoachFtpChangesExternally
  \/ OpenFtpSheet
  \/ CloseFtpSheet
  \/ BackgroundTriggerFtpLoad
  \/ LoadResolvesOk
  \/ LoadResolvesFailed
  \/ StartFtpAnswer
  \/ AnswerResolvesWritten
  \/ AnswerResolvesFailed

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 1:
\* At most one answer RPC runs at a time, only with a visible proposal, and close()
\* cannot dismiss the sheet while an answer is in flight.
SingleAnswerAndLockedClose ==
  ~doubleAnswerOrBadClose

\* Rule 2 (Findings F2 / F2b on 96031cc80, fixed: stale FTP reason flash on open + open across view switch):
\* Opening the FTP sheet or returning to Activity review never renders stale cached
\* FTP/proposal data before the fresh read lands.
NoStaleFtpOnOpen ==
  ~staleOpenFlash

\* Rule 3 (Finding F3 on 96031cc80, fixed: load() during answer() hijacked generation):
\* An overlapping ftp.load() never overwrites the panel during an in-flight answer
\* or reverts the panel to pre-answer FTP data after an answer resolves.
AnswerNeverOverwrittenByLoad ==
  ~answerClobbered

\* Rule 4 (Finding F4 on 96031cc80, fixed: sticky notice = "written" survived a later load()):
\* The "written" notice always refers to the FTP version actually written, and a later
\* external FTP change on load() never has refreshRides() suppressed by a leftover notice.
WrittenNoticeMatchesLatestFtp ==
  /\ (panelKind = "ready" /\ panelNotice = "written") => (panelVer = writtenVer)
  /\ ~refreshSuppressed

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessAnswerWritten ==
  ~(writtenVer > 0 /\ panelNotice = "written")

WitnessOpenAfterExternalChange ==
  ~(view = "activity-review" /\ panelOpen /\ coachVer >= 2)

WitnessLoadDuringAnswer ==
  ~(answerInFlight /\ loadInFlight.active)

WitnessExternalChangeAfterWrite ==
  ~(writtenVer > 0 /\ coachVer > writtenVer /\ panelVer = coachVer)

====
